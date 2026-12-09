package org.reins.se3353.se3353_15_geospatialindex;

import org.reins.se3353.se3353_15_geospatialindex.entity.Personprops;
import org.reins.se3353.se3353_15_geospatialindex.repository.PersonRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.data.geo.Distance;
import org.springframework.data.geo.Metrics;
import org.springframework.data.geo.Point;

@SpringBootApplication
public class Se335315GeospatialindexApplication implements CommandLineRunner {

    @Autowired
    private PersonRepository repository;

    public static void main(String[] args) {
        SpringApplication.run(Se335315GeospatialindexApplication.class, args);
    }

    @Override
    public void run(String... args) throws Exception {

        // fetch all persons
        System.out.println("Persons found with findAll():");
        System.out.println("-------------------------------");
        Point point = new Point(100, 90);
        Distance distance = new Distance(100, Metrics.KILOMETERS);
        for (Personprops person : repository.findByPropertiesNear(point, distance)) {
            System.out.println(person.getFirstName() + " " + person.getLastName()
                    + " " + person.getProperties()[0] + " " + person.getProperties()[1] );
        }
        System.out.println();


        // fetch an individual person
        System.out.println("Persons found with findByFirstNameAndLastName('Bei', 'Liu'):");
        System.out.println("--------------------------------");
        for (Personprops person : repository.findByFirstNameAndLastName("Bei","Liu")) {
            System.out.println(person.getFirstName() + " " + person.getLastName() + " " + person.getProperties());
        }
        System.out.println();

        // fetch an individual person
        System.out.println("Persons found with findByPropertiesRange():");
        System.out.println("--------------------------------");
        point = new Point(100, 90);
        double dis = 500;
        for (Personprops person : repository.findByPropertiesRange(point, dis)) {
            System.out.println(person.getFirstName() + " " + person.getLastName()
                    + " " + person.getProperties()[0] + " " + person.getProperties()[1]);
        }
    }

}
