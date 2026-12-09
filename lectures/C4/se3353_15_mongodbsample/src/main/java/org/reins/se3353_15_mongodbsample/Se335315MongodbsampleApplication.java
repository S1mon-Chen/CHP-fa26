package org.reins.se3353_15_mongodbsample;

import org.reins.se3353_15_mongodbsample.entity.Person;
import org.reins.se3353_15_mongodbsample.repository.PersonRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class Se335315MongodbsampleApplication implements CommandLineRunner {

    @Autowired
    private PersonRepository repository;

    public static void main(String[] args) {
        SpringApplication.run(Se335315MongodbsampleApplication.class, args);
    }

    @Override
    public void run(String... args) throws Exception {
        repository.deleteAll();

        // save a couple of perosns
        repository.save(new Person("1","Cao", "Cao"));
        repository.save(new Person("2","Bei", "Liu"));
        repository.save(new Person("3","Quan", "Sun"));

        // fetch all persons
        System.out.println("Persons found with findAll():");
        System.out.println("-------------------------------");
        for (Person person : repository.findAll()) {
            System.out.println(person.getFirstName() + " " + person.getLastName());
        }
        System.out.println();

        // fetch an individual person
        System.out.println("Persons found with findByFirstName('Bei'):");
        System.out.println("--------------------------------");
        for (Person person : repository.findByFirstName("Bei")) {
            System.out.println(person.getFirstName() + " " + person.getLastName());
        }
        System.out.println();

        System.out.println("Persons found with findByLastName('Sun'):");
        System.out.println("--------------------------------");
        for (Person person : repository.findByLastName("Sun")) {
            System.out.println(person.getFirstName() + " " + person.getLastName());
        }
    }
}