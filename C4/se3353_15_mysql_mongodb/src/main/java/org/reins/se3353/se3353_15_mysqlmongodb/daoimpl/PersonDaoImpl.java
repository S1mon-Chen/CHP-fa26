package org.reins.se3353.se3353_15_mysqlmongodb.daoimpl;

import org.reins.se3353.se3353_15_mysqlmongodb.dao.PersonDao;
import org.reins.se3353.se3353_15_mysqlmongodb.entity.Person;
import org.reins.se3353.se3353_15_mysqlmongodb.entity.PersonIcon;
import org.reins.se3353.se3353_15_mysqlmongodb.repository.PersonIconRepository;
import org.reins.se3353.se3353_15_mysqlmongodb.repository.PersonRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Repository;

import java.util.Optional;

@Repository
public class PersonDaoImpl implements PersonDao {
    @Autowired
    private PersonRepository personRepository;
    @Autowired
    private PersonIconRepository personIconRepository;

    @Override
    public Person findOne(Integer id) {
        Person person = personRepository.getOne(id);
        Optional<PersonIcon> icon = personIconRepository.findById(id);
        if (icon.isPresent()){
             System.out.println("Not Null " + id);
             person.setIcon(icon.get());
        }
        else{
            person.setIcon(null);
            System.out.println("It's Null");
        }
        return person;
    }
}
